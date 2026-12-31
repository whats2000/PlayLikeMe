// The motion over a step's marks (OpMarks, OpOverlay). The marks are still; once the step has rested
// each moves once, in order, alone: the others are faint until the last has had its turn. Not while
// scrubbing, nor while following a run that acts (an Observe run followed: each new suggestion plays, and the
// same one made again does not).
// Asked for (↻, the marks turned on, an action pointed at), it plays again at once. With reduced
// motion nothing plays by itself, and one asked for is lit in turn instead of moved.
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { motionMs } from '../canvas/motion'
import { alike, opMs, type Op } from '../domain/ops'
import { useInspector } from '../stores/inspector'
import { useRun } from '../stores/run'

const REST_MS = 280
/** between two turns, so the same one's motion can start over */
const GAP_MS = 20

export interface OpPlay {
  /** the marks are to be seen: turned on, or one is pointed at */
  shown: boolean
  /** the one that moves now */
  moves(o: Op): boolean
  /** the others are faint beside it: its turn, or pointed at */
  lit(o: Op): boolean
  /** some are faint now */
  picked: boolean
  /** the run is being followed as it goes */
  live: boolean
  replay(): void
}

/** `step`: the step the ops are of, when that is not the current one */
export function useOpPlay(ops: () => readonly Op[], frame: () => string | null, step?: () => number | null): OpPlay {
  const ins = useInspector()
  const run = useRun()
  const turn = ref<string | null>(null)
  const solo = ref(false)
  const still = ref(false)
  let timer: ReturnType<typeof setTimeout> | undefined
  const live = computed(() => run.follow && run.doc?.run?.status === 'running')

  function halt(): void {
    clearTimeout(timer)
    turn.value = null
  }
  function next(left: readonly Op[]): void {
    halt()
    const [o, ...rest] = left
    if (!o) {
      solo.value = false
      return
    }
    timer = setTimeout(() => {
      turn.value = o.key
      timer = setTimeout(() => next(rest), opMs(o))
    }, GAP_MS)
  }
  function start(list: readonly Op[]): void {
    still.value = !motionMs()
    solo.value = list.length > 1
    next(list)
  }

  watch(
    () => ({ live: live.value, ops: ops(), at: live.value ? '' : `${step?.() ?? run.index}|${frame()}` }),
    (now, was) => {
      if (was && now.live === was.live && now.at === was.at && alike(now.ops, was.ops)) return
      halt()
      solo.value = false
      if (!ins.opsOn || !motionMs() || (live.value && run.doc?.run?.mode !== 'observe')) return
      solo.value = ops().length > 1
      timer = setTimeout(() => start(ops()), REST_MS)
    },
    { immediate: true },
  )
  watch(
    () => ins.opsOn,
    (on) => (on ? start(ops()) : halt()),
  )
  watch(
    () => ins.opHot,
    (key) => {
      const o = ops().find((x) => x.key === key)
      if (o) start([o])
    },
  )
  onBeforeUnmount(() => clearTimeout(timer))

  const hot = (o: Op) => ins.opHot === o.key
  const lit = (o: Op) => hot(o) || ((solo.value || still.value) && turn.value === o.key)
  return reactive({
    shown: computed(() => ins.opsOn || ops().some(hot)),
    moves: (o: Op) => !still.value && turn.value === o.key,
    lit,
    picked: computed(() => solo.value || ops().some(lit)),
    live,
    replay: () => (ins.opsOn ? start(ops()) : void (ins.opsOn = true)),
  })
}
